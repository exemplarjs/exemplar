<?xml version="1.0"?>
<!-- Attribute value templates: several expressions, escaped braces, node-sets giving their first node, and computed names. -->
<xsl:stylesheet version="1.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform"
    xmlns:dc="http://purl.org/dc/elements/1.1/" exclude-result-prefixes="dc">
  <xsl:output method="xml" omit-xml-declaration="yes"/>
  <xsl:template match="/catalog">
    <out first="{book/@id}" all-ids="{book/@id}" span="{book[1]/year}-{book[last()]/year}"
        literal="{{not an expression}}" mixed="a{1 + 1}b{{c}}d" title="{book/dc:title}">
      <xsl:for-each select="book[position() &lt;= 2]">
        <xsl:element name="{concat(@genre, '-', position())}">
          <xsl:attribute name="{local-name(*[1])}"><xsl:value-of select="*[1]"/></xsl:attribute>
        </xsl:element>
      </xsl:for-each>
      <a href="books/{@updated}/{book[1]/@id}.html?q={book[1]/author}"/>
    </out>
  </xsl:template>
</xsl:stylesheet>
