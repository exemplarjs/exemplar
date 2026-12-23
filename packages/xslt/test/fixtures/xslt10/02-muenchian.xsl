<?xml version="1.0"?>
<!-- Grouping by genre with the Muenchian method: a key, and generate-id to find each group's first member. -->
<xsl:stylesheet version="1.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform"
    xmlns:dc="http://purl.org/dc/elements/1.1/" exclude-result-prefixes="dc">
  <xsl:output method="xml" omit-xml-declaration="yes" indent="no"/>
  <xsl:key name="by-genre" match="book" use="@genre"/>
  <xsl:template match="/catalog">
    <genres>
      <xsl:for-each select="book[generate-id() = generate-id(key('by-genre', @genre)[1])]">
        <xsl:sort select="@genre"/>
        <genre name="{@genre}" count="{count(key('by-genre', @genre))}">
          <xsl:for-each select="key('by-genre', @genre)">
            <xsl:sort select="dc:title"/>
            <title><xsl:value-of select="dc:title"/></title>
          </xsl:for-each>
        </genre>
      </xsl:for-each>
    </genres>
  </xsl:template>
</xsl:stylesheet>
