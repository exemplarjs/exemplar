<?xml version="1.0"?>
<!-- Whitespace: strip-space and preserve-space, xml:space in the source, xsl:text, and normalize-space. -->
<xsl:stylesheet version="1.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform">
  <xsl:output method="xml" omit-xml-declaration="yes"/>
  <xsl:strip-space elements="*"/>
  <xsl:preserve-space elements="para title"/>
  <xsl:template match="/article">
    <out>
      <title><xsl:value-of select="title"/></title>
      <normalized><xsl:value-of select="normalize-space(title)"/></normalized>
      <children><xsl:value-of select="count(section[1]/node())"/></children>
      <xsl:for-each select="//para">
        <para length="{string-length(.)}" normalized="{normalize-space(.)}"/>
      </xsl:for-each>
      <code><xsl:value-of select="//code"/></code>
      <xsl:text>  kept  </xsl:text>
      <gap>   </gap>
      <gap><xsl:text>   </xsl:text></gap>
    </out>
  </xsl:template>
</xsl:stylesheet>
